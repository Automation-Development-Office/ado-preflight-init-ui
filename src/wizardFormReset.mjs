/**
 * Global "Reset Form" policy — clears wizard draft/UI only.
 * Does not touch Run History, generated playbook plans, Git remotes, or pod workspace.
 */

export function wizardFormResetBlocked({
  bootstrapStatus = 'idle',
  deployStatus = 'idle'
} = {}) {
  return bootstrapStatus === 'running' || deployStatus === 'running';
}

export function freshWizardNavigationState() {
  return {
    initStep: 'setup',
    visitedInit: ['setup'],
    wizardUnlocked: 1
  };
}

export function cloneWizardDefaults(defaults) {
  return JSON.parse(JSON.stringify(defaults || {}));
}
