/**
 * Preview model for the Install OpenShift section and Step 5 (Review & Validate).
 *
 * Joins the two pure generators into the shape the UI draws. It only builds text. It
 * never saves, publishes or runs anything, and every preview carries the sentence that
 * says so, so a rendered file cannot be mistaken for a finished installation.
 */

import {
  GENERATION_STATEMENT,
  generateAutoshiftValues
} from './autoshiftValues.mjs';
import {
  AIRGAP_STATEMENT,
  CONTENT_STATUSES,
  buildAutoshiftAirgapMap,
  renderAutoshiftImageSet
} from './airgapAutoshift.mjs';
import {
  INSTALL_METHOD_AGENT,
  INSTALL_METHOD_AGENT_AUTOSHIFT,
  INSTALL_METHOD_AIRGAPPED,
  disconnectedState,
  installMethodOf,
  usesAutoshift
} from './openshiftInstallMethods.mjs';

const baseName = (path) => String(path).split('/').pop();

/**
 * @returns {{ previews: object[], generation: object, airgap: object }}
 * `previews` is empty for the default Agent-Based Installer that has no explicit
 * Disconnected choice, so the default flow shows nothing new.
 */
export function buildInstallPreviews(source) {
  const agent = source?.openshift?.agent_installer || {};
  const method = installMethodOf(agent);
  const state = disconnectedState(source);
  const generation = generateAutoshiftValues(source);
  const airgap = buildAutoshiftAirgapMap(source);
  const previews = [];

  if (usesAutoshift(agent)) {
    const blocked = !generation.ok;
    previews.push({
      id: 'autoshift-values',
      title: 'Generated AutoShift values',
      state: blocked ? 'blocked' : 'generated',
      stateLabel: blocked ? 'Not generated' : 'Generated, not published',
      statement: GENERATION_STATEMENT,
      errors: generation.errors,
      warnings: generation.warnings,
      notes: generation.notes,
      unsupported: generation.unsupported,
      withheld: generation.withheld,
      repo: generation.repo,
      schema: generation.schema,
      files: generation.files.map((file) => ({
        path: file.path,
        name: baseName(file.path),
        description: file.description,
        content: file.content
      })),
      claims: method === INSTALL_METHOD_AGENT_AUTOSHIFT
        ? 'No ACM enrollment and no AutoShift management has happened.'
        : "No provisioning has started. createCluster stays 'false' in the file."
    });
  }

  if (airgap.applicable && (usesAutoshift(agent) || state.explicit || method === INSTALL_METHOD_AIRGAPPED)) {
    const blocked = airgap.errors.length > 0;
    const files = [];
    if (!blocked && airgap.autoshift) {
      files.push({
        path: 'imageset-config.yaml',
        name: 'imageset-config.yaml',
        description: 'oc-mirror ImageSetConfiguration for the OpenShift release, AutoShift charts and the operators you listed.',
        content: renderAutoshiftImageSet(airgap)
      });
    }
    previews.push({
      id: 'airgap-mapping',
      title: 'Airgap mapping',
      state: blocked ? 'blocked' : 'generated',
      stateLabel: blocked ? 'Not generated' : 'Generated, not mirrored, not verified',
      statement: AIRGAP_STATEMENT,
      errors: airgap.errors,
      warnings: [...airgap.registry.warnings, ...airgap.warnings],
      notes: airgap.notes,
      unsupported: airgap.unsupported,
      statuses: airgap.statuses,
      artifacts: airgap.artifacts,
      assessment: airgap.assessment,
      contentStatuses: CONTENT_STATUSES,
      imagesetValidation: airgap.imagesetValidation,
      companionGaps: airgap.companionGaps,
      files
    });
  }
  return { previews, generation, airgap };
}
