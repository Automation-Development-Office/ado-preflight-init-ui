# Known bugs

Operational issues seen in the lab that are not always fixed yet. Click a title for the full write-up.

## Index

- [Hub large-collection publish timeout](#hub-large-collection-publish-timeout) —
  **Fixed in `infra.automation_development_office` 1.3.16+** (longer pulp waits; large tarballs get ~20m).
  Older preflight images may still hit the old ~3 min timeout.
- [Hub EE skopeo 502 during layer upload](#hub-ee-skopeo-502-during-layer-upload) —
  **Mitigated in `infra.automation_development_office` 1.3.16+** (skopeo + Ansible retries). Persistent
  gateway/proxy outages can still fail after retries.
- [GitLab Gitaly on NFS](#gitlab-gitaly-on-nfs) —
  **Unsupported by GitLab.** ADO refuses NFS for Gitaly by default. An opt-in override exists for testing.
- [GitLab migration fails with out of shared memory](#gitlab-migration-fails-with-out-of-shared-memory) —
  **Fixed in source.** ADO now tunes managed PostgreSQL. A Job that already failed needs a manual retry.

---

## Hub large-collection publish timeout

**Status:** Fixed in collection (`bootstrap_controller` pulp wait knobs). Redeploy
preflight with a rebuilt `infra-automation_development_office-*.tar.gz` to pick it up.

**Where it showed up**

- Preflight component: **Hub update** / hub-only (`hub_update_collection_only`)
- Task: `Publish preflight collection | Resolve pulp href for collection version`
- Typical collection: `redhat.rhel_system_roles` (large tarball).

**What used to happen**

1. Upload to Hub staging succeeded.
2. Bootstrap polled pulp for ~3 minutes (`retries: 36`, `delay: 5`), then failed.
3. Hub EE push never ran because the play stopped in the collection publish loop.
4. The collection often appeared in pulp shortly after the timeout.

**Fix (code)**

- Default pulp wait ~10 minutes (`retries: 60`, `delay: 10`).
- Tarballs >= 30MB use ~20 minutes (`retries: 120`, `delay: 10`).
- Upload `timeout` / `request_timeout` raised for large artifacts.

**If you still see it**

1. Confirm preflight is running the rebuilt collection tarball (restart pod after copy).
2. Re-run the same Hub bootstrap — already-published collections skip; promote/EE can continue.
3. Optional override: raise `bootstrap_controller_hub_publish_large_verify_retries` in extra vars.

---

## Hub EE skopeo 502 during layer upload

**Status:** Mitigated (retries). Not a permanent Hub/route fix.

**Where it shows up**

- Task: `Hub EE | skopeo copy source to Hub registry`
- Symptom: `502 Bad Gateway` (or similar) while pushing layers to the Hub registry.

**Fix (code)**

- `skopeo copy --retry-times` / `--retry-delay` (defaults 8 / `15s`).
- Ansible-level retries (defaults 5 × 30s) that stop early on hard auth failures (401/403).

**If it still fails after retries**

- Check Hub/registry route and ingress; re-run Hub-only bootstrap (collections already published will skip).

---

## GitLab Gitaly on NFS

**Status:** Known limitation of GitLab. ADO offers an opt-in override for testing.

**Where it shows up**

- Preflight component: **GitLab**, field **Gitaly storage class**
- Symptom: Preflight reports `Gitaly storage unsupported`, and the Deploy GitLab job stops with `GitLab does not support Gitaly on NFS.`

**Limitation**

GitLab does not support NFS for repository storage. Gitaly needs a filesystem with reliable POSIX file locking.

**Override**

Select **Allow NFS for Gitaly** directly below **Gitaly storage class**. It is off by default, and the **?** icon beside it explains the risk. The ADO variable is `gitlab_install_allow_unsupported_nfs`. ADO then continues with the selected NFS class and keeps a persistent `ReadWriteOnce` volume. Reruns need the same setting.

**Risks**

Repository operations may be slow, file locking may be unreliable, and repository data may be damaged or lost. Use the override only for non-critical testing.

**Supported alternatives**

Use a block-backed StorageClass, such as OpenShift Data Foundation Ceph RBD, LVM Storage, or your cloud provider's block storage.

---

## GitLab migration fails with out of shared memory

**Status:** Fixed in `infra.automation_development_office` source (`gitlab_install`). Not yet verified on a live cluster.

**Where it shows up**

- Job template: **ADO | Deploy GitLab**
- Symptom: GitLab stays in phase `Preparing` and the `gitlab-migrations-*` Job keeps failing. The migration log shows `ERROR: out of shared memory` and `HINT: You might need to increase "max_locks_per_transaction".`
- Older collections reported only a generic readiness timeout.

**Root cause**

GitLab loads its initial schema in one transaction that holds about 24000 to 28000 locks. ADO started managed PostgreSQL with the image defaults (`max_connections` 100, `max_locks_per_transaction` 64, `shared_buffers` 32MB).

**Fix (code)**

- ADO sets `max_connections` 400, `max_locks_per_transaction` 256 or higher, `shared_buffers` 2GB or more, `work_mem` 8MB, `maintenance_work_mem` 64MB, and `statement_timeout` 60000 ms, following GitLab's required settings for the installed version.
- `shared_buffers` and `max_connections` follow the container memory. The default request is 4Gi.
- Existing ADO-managed databases are updated in place with one restart. Data, volumes, and credentials are kept. External databases are not changed.
- ADO verifies the settings with `SHOW` queries, waits up to 90 minutes, and reports the actual migration error.

**Recovery**

1. Rerun **ADO | Deploy GitLab** with the updated collection so ADO tunes the database.
2. Delete only the failed Job: `oc delete job <migration-job> -n gitlab-system`. Keep the namespace, the database, and its volume.
3. Rerun **ADO | Deploy GitLab**.

See `docs/troubleshooting/gitlab-postgres-tuning-migrations.md`.
