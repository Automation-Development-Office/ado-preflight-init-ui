/**
 * Official scm_tool providers for Step 2 Git Configuration.
 * Dropdown: github, gitlab, bitbucket, gitea, azure_repos (no Other).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wizardGitConfigGaps } from '../src/wizardArchitecture.mjs';

const require = createRequire(import.meta.url);
const {
  GIT_PROVIDERS,
  GIT_PROVIDER_IDS,
  LEGACY_GIT_PROVIDER_IDS,
  isKnownGitProvider,
  isOfficialGitProvider,
  gitProviderLabel,
  gitProviderSelectOptions,
  gitUrlSuggestsToken,
  describeAzureReposUrl
} = require('../git-providers.js');
const { GIT_FORM_DEFAULTS } = require('../git-tls.js');
const {
  resolveGitUsername,
  cleanGitRemoteUrl,
  writeAdoGitCredentials,
  clearAdoGitCredentials,
  redactSecretsForLog
} = require('../git-username.js');

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');
const containerfile = readFileSync(path.join(root, '../Containerfile'), 'utf8');
const TOKEN = 'ado-git-regression-do-not-log';

const FIVE = ['github', 'gitlab', 'bitbucket', 'gitea', 'azure_repos'];

test('dropdown providers are the five official ids in product order', () => {
  assert.deepEqual(GIT_PROVIDER_IDS, FIVE);
  assert.deepEqual(GIT_PROVIDERS.map((p) => p.id), FIVE);
  assert.equal(GIT_PROVIDERS.some((p) => p.id === 'other'), false);
  assert.equal(isOfficialGitProvider('other'), false);
  assert.equal(isKnownGitProvider('other'), true);
  assert.deepEqual(LEGACY_GIT_PROVIDER_IDS, ['other']);
  assert.equal(gitProviderLabel('azure_repos'), 'Azure DevOps (Azure Repos)');
  assert.equal(gitProviderLabel('github'), 'GitHub');
  assert.equal(gitProviderLabel('gitlab'), 'GitLab');
});

test('select options hide Other unless the imported value is legacy other', () => {
  const fresh = gitProviderSelectOptions('github').map((p) => p.id);
  assert.deepEqual(fresh, FIVE);
  assert.equal(fresh.includes('other'), false);

  const legacy = gitProviderSelectOptions('other');
  assert.equal(legacy.some((p) => p.id === 'other'), true);
  assert.equal(legacy.filter((p) => p.id === 'other').length, 1);
  assert.ok(legacy.every((p) => FIVE.includes(p.id) || p.id === 'other'));
});

test('App uses select helper and does not hard-code Other in the dropdown list', () => {
  assert.match(appSrc, /from '\.\.\/git-providers\.js'/);
  assert.match(appSrc, /gitProviderSelectOptions\(data\.scm_tool\)/);
  assert.equal(appSrc.includes("['gitlab', 'bitbucket', 'github', 'other']"), false);
  // Build stage may use COPY --chown=1001:0 so UID 1001 owns the file.
  assert.match(containerfile, /COPY(?: --chown=\S+)? git-providers\.js/);
});

test('all five providers persist with blank-form Git defaults and round-trip JSON', () => {
  for (const scm of FIVE) {
    const config = {
      scm_tool: scm,
      aap: {
        git_url: scm === 'azure_repos'
          ? 'https://dev.azure.com/contoso/Bootstrap/_git/bootstrap-sample'
          : `https://git.example.test/${scm}/bootstrap-sample.git`,
        git_branch: 'main'
      },
      git: {
        ...GIT_FORM_DEFAULTS,
        token: TOKEN,
        username: scm === 'bitbucket' ? '' : 'lab-admin'
      }
    };
    assert.equal(config.git.auto_push, true);
    assert.equal(config.git.skip_tls_verify, true);
    const roundTrip = JSON.parse(JSON.stringify(config));
    assert.equal(roundTrip.scm_tool, scm);
    assert.equal(roundTrip.git.auto_push, true);
    assert.equal(roundTrip.git.skip_tls_verify, true);
    assert.equal(roundTrip.git.token, TOKEN);
  }
});

test('legacy other import is preserved and still resolves store auth', () => {
  const imported = {
    scm_tool: 'other',
    aap: { git_url: 'https://git.custom.example/group/repo.git', git_branch: 'main' },
    git: { ...GIT_FORM_DEFAULTS, token: TOKEN, username: 'svc' }
  };
  assert.equal(isKnownGitProvider(imported.scm_tool), true);
  assert.equal(resolveGitUsername('other', ''), 'oauth2');
  assert.equal(resolveGitUsername('other', 'svc'), 'svc');
  const options = gitProviderSelectOptions(imported.scm_tool);
  assert.ok(options.some((p) => p.id === 'other'));
});

test('provider username defaults: Bitbucket bearer vs store oauth2', () => {
  assert.equal(resolveGitUsername('bitbucket', ''), 'x-token-auth');
  assert.equal(resolveGitUsername('github', ''), 'oauth2');
  assert.equal(resolveGitUsername('gitlab', ''), 'oauth2');
  assert.equal(resolveGitUsername('gitea', ''), 'oauth2');
  assert.equal(resolveGitUsername('azure_repos', ''), 'oauth2');
  assert.equal(resolveGitUsername('azure_repos', 'build'), 'build');
});

test('Azure Repos HTTPS and SSH URL shapes are recognized without rewriting', () => {
  const httpsUrl = 'https://dev.azure.com/contoso/Bootstrap/_git/bootstrap-sample';
  const sshUrl = 'git@ssh.dev.azure.com:v3/contoso/Bootstrap/bootstrap-sample';
  assert.equal(describeAzureReposUrl(httpsUrl).kind, 'azure_https');
  assert.equal(describeAzureReposUrl(sshUrl).kind, 'azure_ssh');
  assert.equal(describeAzureReposUrl(httpsUrl).https, true);
  assert.equal(describeAzureReposUrl(sshUrl).ssh, true);
  const cleaned = cleanGitRemoteUrl(
    `https://user:${TOKEN}@dev.azure.com/contoso/Bootstrap/_git/bootstrap-sample`
  );
  assert.equal(cleaned.includes(TOKEN), false);
  assert.equal(cleaned.includes('@') && cleaned.includes('user:'), false);
  assert.match(cleaned, /^https:\/\/dev\.azure\.com\//);
  assert.equal(cleanGitRemoteUrl(sshUrl), sshUrl);
});

test('Azure Repos and Gitea use store credentials; Bitbucket stays bearer', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-git-providers-'));
  try {
    const azure = writeAdoGitCredentials({
      repoUrl: 'https://dev.azure.com/contoso/Bootstrap/_git/bootstrap-sample',
      token: TOKEN,
      username: '',
      scmTool: 'azure_repos',
      homeDir: home
    });
    assert.equal(azure.kind, 'store');
    const azureBody = fs.readFileSync(azure.path, 'utf8');
    assert.match(azureBody, /^https:\/\/oauth2:/);
    assert.equal(azureBody.includes(TOKEN), true);
    assert.equal(fs.existsSync(path.join(home, '.ado-git-bearer')), false);

    clearAdoGitCredentials(home);
    const bitbucket = writeAdoGitCredentials({
      repoUrl: 'https://bitbucket.example.test/scm/lab/bootstrap.git',
      token: TOKEN,
      username: '',
      scmTool: 'bitbucket',
      homeDir: home
    });
    assert.equal(bitbucket.kind, 'bearer');
    assert.match(fs.readFileSync(bitbucket.path, 'utf8'), /Authorization: Bearer /);

    const logged = redactSecretsForLog(
      `git clone https://oauth2:${TOKEN}@dev.azure.com/contoso/Bootstrap/_git/repo\n`
    );
    assert.equal(logged.includes(TOKEN), false);
  } finally {
    clearAdoGitCredentials(home);
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('wizard gaps require PAT for HTTPS Azure/Gitea hosts but not SSH', () => {
  assert.equal(gitUrlSuggestsToken('https://dev.azure.com/o/p/_git/r'), true);
  assert.equal(gitUrlSuggestsToken('git@ssh.dev.azure.com:v3/o/p/r'), false);
  assert.equal(gitUrlSuggestsToken('https://gitea.example.test/org/repo.git'), true);

  // PAT is required only when auto_push is on (documented blank-form / import default).
  const httpsGaps = wizardGitConfigGaps({
    aap: { git_url: 'https://dev.azure.com/contoso/Bootstrap/_git/bootstrap-sample' },
    git: { token: '', auto_push: true }
  });
  assert.ok(httpsGaps.includes('Git personal access token'));

  const sshGaps = wizardGitConfigGaps({
    aap: { git_url: 'git@ssh.dev.azure.com:v3/contoso/Bootstrap/bootstrap-sample' },
    git: { token: '', auto_push: true }
  });
  assert.equal(sshGaps.includes('Git personal access token'), false);

  const ok = wizardGitConfigGaps({
    aap: { git_url: 'https://dev.azure.com/contoso/Bootstrap/_git/bootstrap-sample' },
    git: { token: TOKEN, auto_push: true }
  });
  assert.equal(ok.includes('Git personal access token'), false);
});
