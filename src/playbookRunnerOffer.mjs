/**
 * When Step 6 may offer the No-AAP Ansible Playbook Runner.
 * Bootstrap success = playbooks generated — not that components were deployed.
 */

export function availablePlaybookSteps(plan) {
  return (Array.isArray(plan?.steps) ? plan.steps : []).filter(
    (step) => step && step.available !== false && (step.playbook || step.id)
  );
}

/**
 * @param {object} opts
 * @param {boolean} [opts.aapEnabled] false = Not using AAP
 * @param {boolean} [opts.simulationMode]
 * @param {boolean} [opts.generateOnlyResult] last result was generate-only / simulation
 * @param {string} [opts.bootstrapStatus]
 * @param {object|null} [opts.componentPlan] plan loaded from the completed local bootstrap
 */
export function shouldOfferPlaybookRunner({
  aapEnabled = true,
  simulationMode = false,
  generateOnlyResult = false,
  bootstrapStatus = 'idle',
  componentPlan = null
} = {}) {
  if (aapEnabled !== false) return false;
  if (simulationMode || generateOnlyResult) return false;
  if (bootstrapStatus !== 'complete') return false;
  return availablePlaybookSteps(componentPlan).length > 0;
}

/**
 * Human-readable empty-state for Generated Playbooks (and diagnostics).
 * @returns {{ summary: string, details: string[] }}
 */
export function playbookRunnerEmptyDiagnostics({
  aapEnabled = true,
  simulationMode = false,
  generateOnlyResult = false,
  bootstrapStatus = 'idle',
  componentPlan = null,
  selection = null,
  bootstrapResult = null
} = {}) {
  const details = [];
  if (aapEnabled !== false) {
    return {
      summary: 'Playbook runner is only available when Not using AAP is selected.',
      details
    };
  }
  if (simulationMode || generateOnlyResult) {
    return {
      summary: 'Simulation / Generate Only create artifacts only — they do not open the live playbook runner.',
      details
    };
  }
  if (bootstrapStatus === 'failed') {
    return {
      summary: 'Bootstrap failed. Fix the error and re-run Bootstrap before previewing playbooks. A previous successful run is not offered.',
      details
    };
  }
  if (bootstrapStatus !== 'complete') {
    return {
      summary: 'Complete Bootstrap successfully first. Generation writes the playbooks; this runner executes them afterward.',
      details
    };
  }
  if (!componentPlan) {
    return {
      summary: 'No local playbook plan is available for this Bootstrap run. Re-run Bootstrap with Not using AAP.',
      details
    };
  }
  if (availablePlaybookSteps(componentPlan).length === 0) {
    const completeness = bootstrapResult?.generationCompleteness;
    if (completeness && completeness.ok === false && Array.isArray(completeness.errors)) {
      completeness.errors.forEach((msg) => details.push(String(msg)));
      if (Array.isArray(completeness.missing) && completeness.missing.length) {
        details.push(`Missing: ${completeness.missing.join(', ')}`);
      }
      if (bootstrapResult?.runId) {
        details.push(`Run ID: ${bootstrapResult.runId}`);
      }
      return {
        summary:
          'Bootstrap finished (Ansible exit 0), but requested playbooks were not generated. '
          + 'Do not treat Certificate Manager deploy as a substitute for Default Ingress Certificate.',
        details
      };
    }
    const apps = Array.isArray(selection?.selected_component_apps)
      ? selection.selected_component_apps
      : (Array.isArray(bootstrapResult?.selectedComponentApps)
        ? bootstrapResult.selectedComponentApps
        : []);
    const opts = selection?.component_options?.openshift || [];
    const ingress = opts.includes('update_default_ingress')
      || selection?.component_config?.cert_manager?.update_default_ingress === true;
    const cmFlag = selection?.component_config?.cert_manager?.update_default_ingress;
    if (apps.length) {
      details.push(`Bootstrap selected_component_apps: ${apps.join(', ')}`);
    } else {
      details.push('Bootstrap selected_component_apps: (empty)');
    }
    if (opts.length) {
      details.push(`OpenShift options: ${opts.join(', ')}`);
    }
    if (ingress) {
      details.push(
        cmFlag === true
          ? 'Default Ingress Certificate is selected and cert_manager.update_default_ingress=true, but no playbook files were found in the generated plan. Rebuild the infra.ado collection with the No-AAP ingress playbook gate fix, then re-run Bootstrap.'
          : 'Default Ingress Certificate is selected, but cert_manager.update_default_ingress was missing from the written preflight JSON (collection could not scaffold the ingress playbook). Re-run Bootstrap with the fixed Preflight payload.'
      );
    } else {
      details.push(
        'No OpenShift apps or options that produce local playbooks were resolved. Select an OpenShift application or option (for example Default Ingress Certificate or NFS CSI), then re-run Bootstrap.'
      );
    }
    if (bootstrapResult?.runId) {
      details.push(`Run ID: ${bootstrapResult.runId}`);
    }
    return {
      summary: 'Bootstrap completed, but no runnable playbooks were generated for the current selection.',
      details
    };
  }
  return { summary: '', details };
}

export function playbookRunnerEmptyReason(opts = {}) {
  return playbookRunnerEmptyDiagnostics(opts).summary;
}
