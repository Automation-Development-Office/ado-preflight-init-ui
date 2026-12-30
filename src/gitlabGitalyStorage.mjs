/**
 * Gitaly storage checks for the GitLab form. NFS stays allowed for every other
 * volume. Keep these rules in step with gitlab_storage_suitable and
 * gitlab_gitaly_storage_plan in ado/plugins/filter/gitlab_install.py.
 */
const text = value => String(value ?? '').trim();

export const GITALY_STORAGE_REQUIREMENT = 'Gitaly stores Git repositories and needs block storage or another filesystem with reliable POSIX file locking. GitLab does not support Gitaly on NFS.';

export const GITALY_NFS_OVERRIDE_HELP = 'GitLab does not support NFS for Gitaly. Performance, locking, and data integrity issues may occur. Use this only for non-critical testing. When off, ADO stops if Gitaly would use NFS storage.';

/** Explicit opt-in only. Maps to gitlab_install_allow_unsupported_nfs. */
export function gitalyNfsAllowed(config) {
  return ['true', '1', 'yes', 'y', 'on'].includes(text(config?.allow_unsupported_nfs).toLowerCase());
}

export function gitalyIncompatible(item) {
  return text(item?.provisioner).toLowerCase().includes('nfs');
}

/** Read StorageClasses and the class of an existing Gitaly volume. Null when classes cannot be listed. */
export async function discoverGitalyStorage({ get, namespace, installed = false, parseClasses }) {
  const ns = encodeURIComponent(text(namespace) || 'gitlab-system');
  const none = { ok: false };
  const [classes, pvc, cr] = await Promise.all([
    get('/apis/storage.k8s.io/v1/storageclasses'),
    get(`/api/v1/namespaces/${ns}/persistentvolumeclaims/repo-data-gitlab-gitaly-0`),
    installed ? get(`/apis/apps.gitlab.com/v1beta1/namespaces/${ns}/gitlabs/gitlab`) : none
  ]);
  if (!classes.ok) return null;
  const values = (cr.ok && cr.body?.spec?.chart?.values) || {};
  const recorded = text(values.global?.storageClass) || text(values.gitlab?.gitaly?.persistence?.storageClass);
  return {
    classes: parseClasses(classes.body),
    existing: recorded || (pvc.ok ? text(pvc.body?.spec?.storageClassName) : '')
  };
}

/**
 * Resolve the class ADO will use and explain any problem.
 * found: { classes, existing } or null before discovery.
 */
export function gitalyStorageCheck(config = {}, found = null) {
  const classes = Array.isArray(found?.classes) ? found.classes : [];
  const existing = text(found?.existing);
  const requested = text(config.storage);
  const defaults = classes.filter(item => item.default);
  const storageClass = requested || existing || (defaults.length === 1 ? defaults[0].name : '');
  const incompatible = classes.filter(gitalyIncompatible).map(item => item.name);
  const compatible = classes.filter(item => !gitalyIncompatible(item)).map(item => item.name);
  const chosen = classes.find(item => item.name === storageClass);
  let warning = '';
  if (existing && requested && requested !== existing) {
    warning = `The existing Gitaly volume uses ${existing}. Keep that class or clear this field. ADO does not move existing volumes.`;
  } else if (chosen && gitalyIncompatible(chosen) && !gitalyNfsAllowed(config)) {
    const cause = `${requested || existing ? 'Storage class' : 'The cluster default storage class'} ${chosen.name} uses NFS (${chosen.provisioner}), which GitLab does not support for Gitaly.`;
    const advice = existing
      ? 'The existing Gitaly volume stays unchanged. Moving it requires a manual migration outside ADO.'
      : compatible.length
        ? `Choose another class, such as ${compatible[0]}.`
        : 'This cluster has no other storage class. A cluster administrator must provide suitable storage before GitLab can be installed.';
    warning = `Unsupported Gitaly storage. ${cause} ${advice} ADO will stop before creating GitLab dependencies.`;
  }
  return { storageClass, existing, incompatible, warning };
}
