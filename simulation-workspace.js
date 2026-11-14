/**
 * Disposable local git + workdir for Simulation Mode.
 * Keeps generation off the live /workspace/bootstrap-sample clone.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

function runGit(args, cwd, env = {}) {
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

/**
 * Create an isolated simulation run directory with a local bare git remote.
 * Seeds the branch the form will clone (`--branch <name> --single-branch`), so
 * custom branches like summit-connect work without contacting external Git.
 * @param {string} workRoot
 * @param {{ branch?: string }} [options]
 * @returns {{ runId: string, runRoot: string, repoDir: string, bareGit: string, gitUrl: string, branch: string }}
 */
function createSimulationWorkspace(workRoot, options = {}) {
  const branch = String(options.branch || 'main').trim() || 'main';
  const runId = crypto.randomUUID();
  const runRoot = path.join(workRoot, 'simulation-runs', runId);
  const bareGit = path.join(runRoot, 'remote.git');
  const seedDir = path.join(runRoot, 'seed');
  const repoDir = path.join(runRoot, 'bootstrap-sample');

  fs.mkdirSync(runRoot, { recursive: true });
  runGit(['init', '--bare', bareGit], runRoot);
  runGit(['clone', bareGit, seedDir], runRoot);
  runGit(['checkout', '-b', branch], seedDir);
  fs.writeFileSync(
    path.join(seedDir, 'README.md'),
    '# ADO Preflight Simulation\n\nLocal-only generation workspace. Not pushed to external Git.\n'
  );
  runGit(['add', 'README.md'], seedDir);
  runGit(
    ['-c', 'user.email=ado-simulation@localhost', '-c', 'user.name=ADO Simulation', 'commit', '-m', 'simulation seed'],
    seedDir
  );
  runGit(['push', '-u', 'origin', branch], seedDir);

  try {
    fs.rmSync(seedDir, { recursive: true, force: true });
  } catch (_err) {
    /* ignore */
  }

  return {
    runId,
    runRoot,
    repoDir,
    bareGit,
    branch,
    gitUrl: `file://${bareGit}`
  };
}

/** Remove older simulation-runs, keeping the newest `keep` directories. */
function pruneSimulationWorkspaces(workRoot, keep = 3) {
  const root = path.join(workRoot, 'simulation-runs');
  if (!fs.existsSync(root)) return [];
  const entries = fs.readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => {
      const full = path.join(root, d.name);
      let mtime = 0;
      try {
        mtime = fs.statSync(full).mtimeMs;
      } catch (_err) {
        mtime = 0;
      }
      return { full, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime);

  const removed = [];
  entries.slice(Math.max(0, keep)).forEach(entry => {
    try {
      fs.rmSync(entry.full, { recursive: true, force: true });
      removed.push(entry.full);
    } catch (_err) {
      /* ignore */
    }
  });
  return removed;
}

module.exports = {
  createSimulationWorkspace,
  pruneSimulationWorkspaces
};
